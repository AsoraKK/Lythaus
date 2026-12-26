//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:lythaus_api_client/src/model/fellowship_article.dart';
import 'package:lythaus_api_client/src/model/fellowship_link.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'correct_fellowship_report_request.g.dart';

/// CorrectFellowshipReportRequest
///
/// Properties:
/// * [humanAuthored]
/// * [title]
/// * [article]
/// * [method]
/// * [disclosures]
/// * [sources]
/// * [correction]
/// * [previousVersion]
@BuiltValue()
abstract class CorrectFellowshipReportRequest implements FellowshipArticle, Built<CorrectFellowshipReportRequest, CorrectFellowshipReportRequestBuilder> {
  @BuiltValueField(wireName: r'previousVersion')
  int get previousVersion;

  @BuiltValueField(wireName: r'correction')
  String get correction;

  CorrectFellowshipReportRequest._();

  factory CorrectFellowshipReportRequest([void updates(CorrectFellowshipReportRequestBuilder b)]) = _$CorrectFellowshipReportRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(CorrectFellowshipReportRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<CorrectFellowshipReportRequest> get serializer => _$CorrectFellowshipReportRequestSerializer();
}

class _$CorrectFellowshipReportRequestSerializer implements PrimitiveSerializer<CorrectFellowshipReportRequest> {
  @override
  final Iterable<Type> types = const [CorrectFellowshipReportRequest, _$CorrectFellowshipReportRequest];

  @override
  final String wireName = r'CorrectFellowshipReportRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    CorrectFellowshipReportRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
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
    yield r'previousVersion';
    yield serializers.serialize(
      object.previousVersion,
      specifiedType: const FullType(int),
    );
    yield r'humanAuthored';
    yield serializers.serialize(
      object.humanAuthored,
      specifiedType: const FullType(bool),
    );
    yield r'disclosures';
    yield serializers.serialize(
      object.disclosures,
      specifiedType: const FullType(String),
    );
    yield r'correction';
    yield serializers.serialize(
      object.correction,
      specifiedType: const FullType(String),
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
  }

  @override
  Object serialize(
    Serializers serializers,
    CorrectFellowshipReportRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required CorrectFellowshipReportRequestBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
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
        case r'previousVersion':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.previousVersion = valueDes;
          break;
        case r'humanAuthored':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.humanAuthored = valueDes;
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
            specifiedType: const FullType(String),
          ) as String;
          result.correction = valueDes;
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
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  CorrectFellowshipReportRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = CorrectFellowshipReportRequestBuilder();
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
