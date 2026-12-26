//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:lythaus_api_client/src/model/fellowship_link.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'read_fellowship_report200_response.g.dart';

/// ReadFellowshipReport200Response
///
/// Properties:
/// * [id]
/// * [title]
/// * [byline]
/// * [publishedAt]
/// * [canonicalPath]
/// * [version]
/// * [article]
/// * [specialty]
/// * [method]
/// * [sources]
/// * [disclosures]
/// * [correction]
@BuiltValue()
abstract class ReadFellowshipReport200Response implements Built<ReadFellowshipReport200Response, ReadFellowshipReport200ResponseBuilder> {
  @BuiltValueField(wireName: r'id')
  String get id;

  @BuiltValueField(wireName: r'title')
  String get title;

  @BuiltValueField(wireName: r'byline')
  String get byline;

  @BuiltValueField(wireName: r'publishedAt')
  DateTime get publishedAt;

  @BuiltValueField(wireName: r'canonicalPath')
  String get canonicalPath;

  @BuiltValueField(wireName: r'version')
  int get version;

  @BuiltValueField(wireName: r'article')
  String get article;

  @BuiltValueField(wireName: r'specialty')
  String get specialty;

  @BuiltValueField(wireName: r'method')
  String get method;

  @BuiltValueField(wireName: r'sources')
  BuiltList<FellowshipLink> get sources;

  @BuiltValueField(wireName: r'disclosures')
  String get disclosures;

  @BuiltValueField(wireName: r'correction')
  String? get correction;

  ReadFellowshipReport200Response._();

  factory ReadFellowshipReport200Response([void updates(ReadFellowshipReport200ResponseBuilder b)]) = _$ReadFellowshipReport200Response;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ReadFellowshipReport200ResponseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ReadFellowshipReport200Response> get serializer => _$ReadFellowshipReport200ResponseSerializer();
}

class _$ReadFellowshipReport200ResponseSerializer implements PrimitiveSerializer<ReadFellowshipReport200Response> {
  @override
  final Iterable<Type> types = const [ReadFellowshipReport200Response, _$ReadFellowshipReport200Response];

  @override
  final String wireName = r'ReadFellowshipReport200Response';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ReadFellowshipReport200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'id';
    yield serializers.serialize(
      object.id,
      specifiedType: const FullType(String),
    );
    yield r'title';
    yield serializers.serialize(
      object.title,
      specifiedType: const FullType(String),
    );
    yield r'byline';
    yield serializers.serialize(
      object.byline,
      specifiedType: const FullType(String),
    );
    yield r'publishedAt';
    yield serializers.serialize(
      object.publishedAt,
      specifiedType: const FullType(DateTime),
    );
    yield r'canonicalPath';
    yield serializers.serialize(
      object.canonicalPath,
      specifiedType: const FullType(String),
    );
    yield r'version';
    yield serializers.serialize(
      object.version,
      specifiedType: const FullType(int),
    );
    yield r'article';
    yield serializers.serialize(
      object.article,
      specifiedType: const FullType(String),
    );
    yield r'specialty';
    yield serializers.serialize(
      object.specialty,
      specifiedType: const FullType(String),
    );
    yield r'method';
    yield serializers.serialize(
      object.method,
      specifiedType: const FullType(String),
    );
    yield r'sources';
    yield serializers.serialize(
      object.sources,
      specifiedType: const FullType(BuiltList, [FullType(FellowshipLink)]),
    );
    yield r'disclosures';
    yield serializers.serialize(
      object.disclosures,
      specifiedType: const FullType(String),
    );
    yield r'correction';
    yield object.correction == null ? null : serializers.serialize(
      object.correction,
      specifiedType: const FullType.nullable(String),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ReadFellowshipReport200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ReadFellowshipReport200ResponseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'id':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.id = valueDes;
          break;
        case r'title':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.title = valueDes;
          break;
        case r'byline':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.byline = valueDes;
          break;
        case r'publishedAt':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(DateTime),
          ) as DateTime;
          result.publishedAt = valueDes;
          break;
        case r'canonicalPath':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.canonicalPath = valueDes;
          break;
        case r'version':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.version = valueDes;
          break;
        case r'article':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.article = valueDes;
          break;
        case r'specialty':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.specialty = valueDes;
          break;
        case r'method':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.method = valueDes;
          break;
        case r'sources':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(FellowshipLink)]),
          ) as BuiltList<FellowshipLink>;
          result.sources.replace(valueDes);
          break;
        case r'disclosures':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.disclosures = valueDes;
          break;
        case r'correction':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType.nullable(String),
          ) as String?;
          if (valueDes == null) continue;
          result.correction = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ReadFellowshipReport200Response deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ReadFellowshipReport200ResponseBuilder();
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
