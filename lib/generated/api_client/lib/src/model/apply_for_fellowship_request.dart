//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:lythaus_api_client/src/model/fellowship_link.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'apply_for_fellowship_request.g.dart';

/// ApplyForFellowshipRequest
///
/// Properties:
/// * [specialty] - Field selected from the available specialties
/// * [samples]
@BuiltValue()
abstract class ApplyForFellowshipRequest implements Built<ApplyForFellowshipRequest, ApplyForFellowshipRequestBuilder> {
  /// Field selected from the available specialties
  @BuiltValueField(wireName: r'specialty')
  String get specialty;

  @BuiltValueField(wireName: r'samples')
  BuiltList<FellowshipLink> get samples;

  ApplyForFellowshipRequest._();

  factory ApplyForFellowshipRequest([void updates(ApplyForFellowshipRequestBuilder b)]) = _$ApplyForFellowshipRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ApplyForFellowshipRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ApplyForFellowshipRequest> get serializer => _$ApplyForFellowshipRequestSerializer();
}

class _$ApplyForFellowshipRequestSerializer implements PrimitiveSerializer<ApplyForFellowshipRequest> {
  @override
  final Iterable<Type> types = const [ApplyForFellowshipRequest, _$ApplyForFellowshipRequest];

  @override
  final String wireName = r'ApplyForFellowshipRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ApplyForFellowshipRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'specialty';
    yield serializers.serialize(
      object.specialty,
      specifiedType: const FullType(String),
    );
    yield r'samples';
    yield serializers.serialize(
      object.samples,
      specifiedType: const FullType(BuiltList, [FullType(FellowshipLink)]),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ApplyForFellowshipRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ApplyForFellowshipRequestBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'specialty':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.specialty = valueDes;
          break;
        case r'samples':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(FellowshipLink)]),
          ) as BuiltList<FellowshipLink>;
          result.samples.replace(valueDes);
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ApplyForFellowshipRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ApplyForFellowshipRequestBuilder();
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
