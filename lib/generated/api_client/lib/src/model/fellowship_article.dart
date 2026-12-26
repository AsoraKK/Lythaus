//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:lythaus_api_client/src/model/fellowship_link.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'fellowship_article.g.dart';

/// FellowshipArticle
///
/// Properties:
/// * [humanAuthored]
/// * [title]
/// * [article]
/// * [method]
/// * [disclosures]
/// * [sources]
@BuiltValue(instantiable: false)
abstract class FellowshipArticle  {
  @BuiltValueField(wireName: r'humanAuthored')
  bool get humanAuthored;

  @BuiltValueField(wireName: r'title')
  String get title;

  @BuiltValueField(wireName: r'article')
  String get article;

  @BuiltValueField(wireName: r'method')
  String get method;

  @BuiltValueField(wireName: r'disclosures')
  String get disclosures;

  @BuiltValueField(wireName: r'sources')
  BuiltList<FellowshipLink> get sources;

  @BuiltValueSerializer(custom: true)
  static Serializer<FellowshipArticle> get serializer => _$FellowshipArticleSerializer();
}

class _$FellowshipArticleSerializer implements PrimitiveSerializer<FellowshipArticle> {
  @override
  final Iterable<Type> types = const [FellowshipArticle];

  @override
  final String wireName = r'FellowshipArticle';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    FellowshipArticle object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'humanAuthored';
    yield serializers.serialize(
      object.humanAuthored,
      specifiedType: const FullType(bool),
    );
    yield r'title';
    yield serializers.serialize(
      object.title,
      specifiedType: const FullType(String),
    );
    yield r'article';
    yield serializers.serialize(
      object.article,
      specifiedType: const FullType(String),
    );
    yield r'method';
    yield serializers.serialize(
      object.method,
      specifiedType: const FullType(String),
    );
    yield r'disclosures';
    yield serializers.serialize(
      object.disclosures,
      specifiedType: const FullType(String),
    );
    yield r'sources';
    yield serializers.serialize(
      object.sources,
      specifiedType: const FullType(BuiltList, [FullType(FellowshipLink)]),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    FellowshipArticle object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  @override
  FellowshipArticle deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return serializers.deserialize(serialized, specifiedType: FullType($FellowshipArticle)) as $FellowshipArticle;
  }
}

/// a concrete implementation of [FellowshipArticle], since [FellowshipArticle] is not instantiable
@BuiltValue(instantiable: true)
abstract class $FellowshipArticle implements FellowshipArticle, Built<$FellowshipArticle, $FellowshipArticleBuilder> {
  $FellowshipArticle._();

  factory $FellowshipArticle([void Function($FellowshipArticleBuilder)? updates]) = _$$FellowshipArticle;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults($FellowshipArticleBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<$FellowshipArticle> get serializer => _$$FellowshipArticleSerializer();
}

class _$$FellowshipArticleSerializer implements PrimitiveSerializer<$FellowshipArticle> {
  @override
  final Iterable<Type> types = const [$FellowshipArticle, _$$FellowshipArticle];

  @override
  final String wireName = r'$FellowshipArticle';

  @override
  Object serialize(
    Serializers serializers,
    $FellowshipArticle object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return serializers.serialize(object, specifiedType: FullType(FellowshipArticle))!;
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required FellowshipArticleBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'humanAuthored':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.humanAuthored = valueDes;
          break;
        case r'title':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.title = valueDes;
          break;
        case r'article':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.article = valueDes;
          break;
        case r'method':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.method = valueDes;
          break;
        case r'disclosures':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.disclosures = valueDes;
          break;
        case r'sources':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(FellowshipLink)]),
          ) as BuiltList<FellowshipLink>;
          result.sources.replace(valueDes);
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  $FellowshipArticle deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = $FellowshipArticleBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}
